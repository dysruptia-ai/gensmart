'use client';

import React from 'react';
import { Zap } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxButton from '../Inbox/InboxButton';
import { resetDay } from '../Today/todayFormat';
import { formatCount, formatUsd, lastDayOfMonth, messageAddons, messagesResetOn, type AddonKey } from './billingFormat';
import styles from './AddonsCard.module.css';

interface Props {
  canBuy: boolean;
  loading: AddonKey | null;
  onBuy: (addon: AddonKey) => void;
}

/** El paquete del medio es el "más elegido", como antes. */
const POPULAR_INDEX = 1;

/**
 * Mensajes extra (web-57), desde MESSAGE_ADDONS. Se muestran en todos los planes (también
 * Enterprise: tiene tope de mensajes y la API deja comprar). Valen hasta el fin del mes calendario.
 */
export default function AddonsCard({ canBuy, loading, onBuy }: Props) {
  const { t, language } = useTranslation();
  const addons = messageAddons();
  const now = new Date();
  return (
    <section className={styles.card} aria-labelledby="billing-addons-title">
      <div>
        <h2 id="billing-addons-title" className={styles.title}>
          {t('billing.addons.sectionTitle')}
        </h2>
        <p className={styles.lead}>{t('billing.addons.oneTimePurchase')}</p>
      </div>
      <ul className={styles.grid}>
        {addons.map((a, i) => {
          const price = formatUsd(a.price, language);
          return (
            <li key={a.key} className={`${styles.addon} ${i === POPULAR_INDEX ? styles.popular : ''}`}>
              {i === POPULAR_INDEX && <span className={styles.tag}>{t('billing.addons.popular')}</span>}
              <span className={styles.count}>{formatCount(a.messages, language)}</span>
              <span className={styles.unit}>{t('billing.addons.extraMessages')}</span>
              <span className={styles.price}>{price}</span>
              <span className={styles.per}>{t('billing.addons.perMessage', { price: formatUsd(a.perMessage, language, 3) })}</span>
              {canBuy && (
                <InboxButton
                  variant={i === POPULAR_INDEX ? 'primary' : 'ghost'}
                  icon={Zap}
                  loading={loading === a.key}
                  disabled={loading !== null && loading !== a.key}
                  onClick={() => onBuy(a.key)}
                  aria-label={t('billing.addons.buyLabel', { n: formatCount(a.messages, language), price })}
                  className={styles.buy}
                >
                  {t('billing.addons.buyNow')}
                </InboxButton>
              )}
            </li>
          );
        })}
      </ul>
      <p className={styles.lead}>
        {canBuy
          ? t('billing.addons.validUntil', {
              last: resetDay(lastDayOfMonth(now), language),
              reset: resetDay(messagesResetOn(now), language),
            })
          : t('billing.addons.memberHint')}
      </p>
    </section>
  );
}
