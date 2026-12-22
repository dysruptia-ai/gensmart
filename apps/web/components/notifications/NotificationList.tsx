'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { Star, AlertTriangle, XCircle, Bell, UserRound, Clock, Unplug, MessageSquareWarning, LayoutTemplate, RotateCcw } from 'lucide-react';
import { Notification } from '@/hooks/useNotifications';
import { useTranslation } from '@/hooks/useTranslation';
import { formatRelativeTime } from '@/lib/formatters';
import styles from './NotificationList.module.css';

interface NotificationListProps {
  notifications: Notification[];
  onMarkAllAsRead: () => void;
  onMarkAsRead: (id: string) => void;
  onClose: () => void;
}

function NotifIcon({ type }: { type: string }) {
  if (type === 'high_score_lead') return <Star size={16} className={styles.iconScore} />;
  if (type === 'plan_usage_80') return <AlertTriangle size={16} className={styles.iconWarning} />;
  if (type === 'plan_usage_100') return <AlertTriangle size={16} className={styles.iconDanger} />;
  if (type === 'plan_canceled') return <XCircle size={16} className={styles.iconDanger} />;
  if (type === 'human_handoff') return <UserRound size={16} className={styles.iconNeutral} />;
  if (type === 'human_handoff_offhours') return <Clock size={16} className={styles.iconWarning} />;
  if (type === 'conversation_transferred') return <UserRound size={16} className={styles.iconNeutral} />;
  if (type === 'conversation_snooze_ended') return <Clock size={16} className={styles.iconNeutral} />;
  if (type === 'conversation_assigned') return <UserRound size={16} className={styles.iconNeutral} />;
  if (type === 'inbox_wait_alert') return <Clock size={16} className={styles.iconWarning} />;
  if (type === 'channel_disconnected') return <Unplug size={16} className={styles.iconWarning} />;
  if (type === 'message_undelivered') return <MessageSquareWarning size={16} className={styles.iconDanger} />;
  if (type === 'template_status') return <LayoutTemplate size={16} className={styles.iconNeutral} />;
  if (type === 'proactive_followup') return <RotateCcw size={16} className={styles.iconWarning} />;
  return <Bell size={16} className={styles.iconNeutral} />;
}

function getNavTarget(notif: Notification): string | null {
  if (notif.type === 'high_score_lead') {
    const contactId = notif.data?.['contactId'] as string | undefined;
    const conversationId = notif.data?.['conversationId'] as string | undefined;
    if (contactId) return `/dashboard/contacts/${contactId}`;
    if (conversationId) return `/dashboard/conversations/${conversationId}`;
  }
  if (
    notif.type === 'human_handoff' ||
    notif.type === 'human_handoff_offhours' ||
    notif.type === 'conversation_transferred' ||
    notif.type === 'conversation_snooze_ended' ||
    notif.type === 'conversation_assigned' ||
    notif.type === 'inbox_wait_alert' ||
    notif.type === 'message_undelivered'
  ) {
    const conversationId = notif.data?.['conversationId'] as string | undefined;
    if (conversationId) return `/dashboard/conversations/${conversationId}`;
    // web-44: "Te asignó N conversaciones" (una sola notificación por lote) abre "Mías"
    if (notif.type === 'conversation_transferred' && Array.isArray(notif.data?.['conversationIds'])) {
      return '/dashboard/conversations?view=mine';
    }
  }
  // web-45: canal desconectado → los Canales de ese agente
  if (notif.type === 'channel_disconnected') {
    const agentId = notif.data?.['agentId'];
    if (typeof agentId === 'string') return `/dashboard/agents/${encodeURIComponent(agentId)}?tab=channels`;
  }
  // web-48c: aprobada o rechazada → Ajustes › Plantillas de WhatsApp, con el detalle de esa plantilla
  if (notif.type === 'template_status') {
    const agentId = notif.data?.['agentId'];
    const templateId = notif.data?.['templateId'];
    const q = new URLSearchParams({ tab: 'whatsapp-templates' });
    if (typeof agentId === 'string') q.set('agent', agentId);
    if (typeof templateId === 'string') q.set('template', templateId);
    return `/dashboard/conversations/settings?${q.toString()}`;
  }
  // web-99: el tercer intento no salió (plantilla, pago o límite) → la pestaña del agente
  if (notif.type === 'proactive_followup') {
    // web-104: a este cliente no se le pudo escribir → su ficha, para contactarlo
    const contactId = notif.data?.['contactId'];
    if (typeof contactId === 'string') return `/dashboard/contacts/${contactId}`;
    // web-104b: pidió una hora fuera de la ventana → su conversación
    const conversationId = notif.data?.['conversationId'];
    if (typeof conversationId === 'string') return `/dashboard/conversations/${conversationId}`;
    const agentId = notif.data?.['agentId'];
    return typeof agentId === 'string' ? `/dashboard/agents/${agentId}?tab=proactive` : null;
  }
  if (notif.type === 'plan_usage_80' || notif.type === 'plan_usage_100' || notif.type === 'plan_canceled') {
    return '/dashboard/billing';
  }
  return null;
}

export default function NotificationList({
  notifications,
  onMarkAllAsRead,
  onMarkAsRead,
  onClose,
}: NotificationListProps) {
  const router = useRouter();
  const { t, language } = useTranslation();
  const hasUnread = notifications.some((n) => !n.read);

  function handleItemClick(notif: Notification) {
    if (!notif.read) {
      onMarkAsRead(notif.id);
    }
    const target = getNavTarget(notif);
    if (target) {
      router.push(target);
      onClose();
    }
  }

  return (
    <div className={styles.dropdown}>
      <div className={styles.header}>
        <span className={styles.headerTitle}>{t('notifications.title')}</span>
        {hasUnread && (
          <button className={styles.markAllBtn} onClick={onMarkAllAsRead}>
            {t('notifications.markAllRead')}
          </button>
        )}
      </div>

      <div className={styles.list}>
        {notifications.length === 0 ? (
          <div className={styles.emptyState}>
            <Bell size={32} className={styles.emptyIcon} />
            <p className={styles.emptyText}>{t('notifications.noNotificationsYet')}</p>
          </div>
        ) : (
          notifications.map((notif) => (
            <button
              key={notif.id}
              className={`${styles.item} ${!notif.read ? styles.itemUnread : ''}`}
              onClick={() => handleItemClick(notif)}
            >
              <span className={styles.itemIcon}>
                <NotifIcon type={notif.type} />
              </span>
              <span className={styles.itemContent}>
                <span className={styles.itemTitle}>{notif.title}</span>
                <span className={styles.itemMessage}>{notif.message}</span>
                <span className={styles.itemTime}>{formatRelativeTime(notif.createdAt, language)}</span>
              </span>
              {!notif.read && (
                <>
                  <span className={styles.unreadDot} aria-hidden="true" />
                  <span className="gsSr">{t('notifications.unread')}</span>
                </>
              )}
            </button>
          ))
        )}
      </div>
    </div>
  );
}
