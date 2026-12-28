'use client';

import React, { memo } from 'react';
import { CalendarClock, FileText, Image as ImageIcon, LayoutTemplate, Mic, RefreshCw, RotateCcw, Smartphone, Trash2, UserRound, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { clockTime } from './inboxFormat';
import AgentStepsBlock from './AgentStepsBlock';
import MessageText from '@/components/app/MessageText/MessageText';
import { MESSAGE_LINK_REL, readLinkButton } from '@/lib/linkify';
import { deliveryReason, humanTemplateName } from './whatsappTemplates';
import { sentWithHumanAgentTag } from './metaWindow';
import { isFromBusinessApp, isImportError } from './businessApp';
import { appointmentTag, isProactiveMessage } from './proactive';
import type { ThreadMessage } from './types';
import styles from './ThreadBubble.module.css';

export interface ThreadBubbleProps {
  message: ThreadMessage;
  /** Nombre de la persona del equipo (mensajes `human`). */
  authorName: string | null;
  /** El mensaje anterior es del mismo autor: no se repite el nombre. */
  continued: boolean;
  onRetry: (id: string) => void;
  onDiscard: (id: string) => void;
  /** web-48: canal de la conversación (la razón de "No entregado" depende de él). */
  channel?: string;
  channelLabel?: string;
  /** Owner o admin: ve dónde revisar un problema de pago. */
  isManager?: boolean;
  /** La conversación es tuya: "Enviar plantilla" en los no entregados por la ventana. */
  onPickTemplate?: () => void;
  /** La conversación es tuya y la ventana está abierta: "Reintentar" en las fallas temporales. */
  onResend?: (content: string) => void;
}

const HANDOFF_URL_PREFIX = 'https://wa.me/';

/**
 * Un mensaje del hilo. Cliente a la izquierda; agente a la derecha (verde); persona del equipo a la
 * derecha, en azul y con su nombre; el resumen de la intervención, centrado.
 */
function ThreadBubble({
  message,
  authorName,
  continued,
  onRetry,
  onDiscard,
  channel = '',
  channelLabel = '',
  isManager = false,
  onPickTemplate,
  onResend,
}: ThreadBubbleProps) {
  const { t, language } = useTranslation();
  const { role, content, metadata } = message;

  if (role === 'system') {
    if (metadata.type !== 'intervention_summary') return null;
    // web-76: suelto solo si no se encontró su evento (el normal va dentro del evento, en InboxThread)
    return (
      <div className={styles.system}>
        <span className={styles.systemLabel}>{t('inbox.thread.events.releasedPlain')}</span>
        <p className={styles.summary}>{content}</p>
      </div>
    );
  }

  const handoff =
    metadata.handoff && typeof metadata.handoff.url === 'string' && metadata.handoff.url.startsWith(HANDOFF_URL_PREFIX)
      ? metadata.handoff
      : null;
  // En la web la URL del traspaso también va en el texto, en su propia línea: se esconde esa línea
  const text = handoff && content.endsWith(`\n${handoff.url}`) ? content.slice(0, -(handoff.url.length + 1)) : content;
  // web-78: botón de la herramienta "Botón con enlace" (el texto guardado no lleva el enlace)
  const linkButton = readLinkButton(metadata);
  const images = metadata.hasImages ? (metadata.images ?? []).filter((img) => img.data) : [];
  const side = role === 'user' ? styles.in : role === 'human' ? styles.human : styles.out;
  const hideText = (text === '[Image]' && metadata.hasImages) || (message.delivery === 'sending' && metadata.isVoiceMessage);
  // web-48: el canal no lo entregó (distinto de `delivery`, que es la llamada a la API desde el navegador)
  const undelivered = !message.delivery && message.deliveryStatus === 'failed' && role !== 'user';
  const kind = message.deliveryError?.kind ?? 'other';
  const reason = undelivered ? deliveryReason(message.deliveryError, channel, t, channelLabel) : '';
  // web-97: el dueño respondió desde la app WhatsApp Business (coexistencia)
  const fromPhone = isFromBusinessApp(message);
  const template = metadata.template && typeof metadata.template.name === 'string' ? metadata.template : null;

  return (
    <div className={`${styles.wrap} ${role === 'user' ? styles.wrapIn : styles.wrapOut}`}>
      {role === 'human' && !continued && <span className={styles.by}>{authorName || t('inbox.row.team')}</span>}
      {role === 'assistant' && !continued && <span className={`${styles.by} ${styles.byAgent}`}>{authorName || t('inbox.row.agent')}</span>}
      <div className={`${styles.bubble} ${side} ${message.delivery === 'failed' || undelivered ? styles.failed : ''}`}>
        {template && (
          <span className={styles.template}>
            <LayoutTemplate size={12} aria-hidden="true" />
            {t('inbox.templates.bubbleLabel', { name: humanTemplateName(template.name) })}
          </span>
        )}
        {role === 'assistant' && isProactiveMessage(metadata) && (
          <span className={styles.template} title={t('inbox.proactive.bubbleTooltip')}>
            <RotateCcw size={12} aria-hidden="true" />
            {t('inbox.proactive.bubbleTag')}
          </span>
        )}
        {role === 'assistant' && appointmentTag(metadata) && (
          <span className={styles.template}>
            <CalendarClock size={12} aria-hidden="true" />
            {t(`inbox.appointments.${appointmentTag(metadata)}`)}
          </span>
        )}
        {role === 'human' && fromPhone && (
          <span className={styles.template} title={t('inbox.businessApp.fromPhoneTooltip')}>
            <Smartphone size={12} aria-hidden="true" />
            {t('inbox.businessApp.fromPhoneTag')}
          </span>
        )}
        {metadata.revoked === true && (
          <span className={styles.template}>
            <Trash2 size={12} aria-hidden="true" />
            {t('inbox.businessApp.revoked')}
          </span>
        )}
        {role === 'human' && sentWithHumanAgentTag(metadata) && (
          <span className={styles.template} title={t('inbox.metaWindow.tagTooltip')}>
            <UserRound size={12} aria-hidden="true" />
            {t('inbox.metaWindow.tag')}
            <span className="gsSr">{` · ${t('inbox.metaWindow.tagTooltip')}`}</span>
          </span>
        )}
        {metadata.isVoiceMessage && (
          <span className={styles.attachment}>
            <Mic size={14} aria-hidden="true" />
            {t('chat_voice_message')}
          </span>
        )}
        {metadata.media && (
          <div className={styles.media}>
            {metadata.media.type === 'image' && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={metadata.media.url}
                alt={metadata.media.caption ?? t('inbox.thread.mediaAlt')}
                className={styles.mediaImage}
                loading="lazy"
              />
            )}
            {metadata.media.type === 'document' && (
              <a href={metadata.media.url} target="_blank" rel="noopener noreferrer" className={styles.document}>
                <FileText size={18} aria-hidden="true" />
                {t('inbox.thread.viewDocument')}
              </a>
            )}
            {metadata.media.type === 'video' && <video src={metadata.media.url} controls className={styles.mediaImage} />}
            {metadata.media.caption && (
              <div className={styles.caption}>
                <MessageText text={metadata.media.caption} linkClassName={styles.textLink} singleStar={channel === 'web' ? 'em' : 'bold'} />
              </div>
            )}
          </div>
        )}
        {images.length > 0 ? (
          <div className={styles.gallery}>
            {images.map((img, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={i}
                src={`data:${img.mimeType};base64,${img.data}`}
                alt={t('inbox.thread.imageAlt', { n: i + 1 })}
                className={styles.mediaImage}
              />
            ))}
          </div>
        ) : metadata.hasImages ? (
          <span className={styles.attachment}>
            <ImageIcon size={14} aria-hidden="true" />
            {metadata.imageCount && metadata.imageCount > 1
              ? `${metadata.imageCount} ${t('chat_images_indicator')}`
              : t('chat_image_indicator')}
          </span>
        ) : null}
        {!hideText && text && (
          <div className={styles.text}>
            {isImportError(text) ? (
              t('inbox.businessApp.importError')
            ) : (
              <MessageText text={text} linkClassName={styles.textLink} singleStar={channel === 'web' ? 'em' : 'bold'} />
            )}
          </div>
        )}
        {linkButton && (
          <div className={styles.handoff}>
            <a href={linkButton.url} target="_blank" rel={MESSAGE_LINK_REL} className={styles.handoffButton}>
              {linkButton.text}
            </a>
          </div>
        )}
        {handoff && (
          <div className={styles.handoff}>
            <a href={handoff.url} target="_blank" rel="noopener noreferrer" className={styles.handoffButton}>
              {handoff.buttonText}
            </a>
            {handoff.contactName && (
              <span className={styles.handoffTo}>{t('inbox.thread.handedOffTo', { name: handoff.contactName })}</span>
            )}
          </div>
        )}
        <span className={styles.meta}>
          {message.delivery === 'sending' ? (
            t('inbox.composer.sending')
          ) : message.delivery === 'failed' ? (
            <span className={styles.failText}>{t('inbox.composer.failed')}</span>
          ) : undelivered ? (
            <span className={styles.failText}>{t('inbox.delivery.undelivered')}</span>
          ) : (
            <>
              {metadata.edited === true && <span className={styles.edited}>{t('inbox.businessApp.edited')} </span>}
              <time dateTime={message.createdAt}>{clockTime(message.createdAt, language)}</time>
            </>
          )}
        </span>
        {undelivered && <span className="gsSr">{t('inbox.delivery.srLabel', { reason })}</span>}
      </div>
      {undelivered && (
        <span className={styles.deliveryReason}>
          <span aria-hidden="true">
            {reason}
            {kind === 'payment' && channel === 'whatsapp' && isManager ? ` ${t('inbox.delivery.kind.paymentAdmin')}` : ''}
          </span>
          {kind === 'window' && channel === 'whatsapp' && onPickTemplate && (
            <button type="button" onClick={onPickTemplate}>
              <LayoutTemplate size={13} aria-hidden="true" />
              {t('inbox.templates.sendTemplate')}
            </button>
          )}
          {kind === 'temporary' && onResend && (
            <button type="button" onClick={() => onResend(message.content)}>
              <RefreshCw size={13} aria-hidden="true" />
              {t('inbox.retry')}
            </button>
          )}
        </span>
      )}
      {role === 'assistant' && <AgentStepsBlock toolsCalled={metadata['toolsCalled']} />}
      {message.delivery === 'failed' && (
        <span className={styles.failActions}>
          <button type="button" onClick={() => onRetry(message.id)}>
            <RefreshCw size={13} aria-hidden="true" />
            {t('inbox.retry')}
          </button>
          <button type="button" onClick={() => onDiscard(message.id)}>
            <X size={13} aria-hidden="true" />
            {t('inbox.composer.discard')}
          </button>
        </span>
      )}
    </div>
  );
}

export default memo(ThreadBubble);
