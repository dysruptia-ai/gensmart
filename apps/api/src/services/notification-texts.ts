/**
 * web-72: textos de la campana que antes estaban fijos en un idioma. Cada función devuelve el título y el
 * mensaje en `es` o `en`; `createNotification({ localized })` los pide por cada persona que la recibe.
 * Lo que viene de afuera (resumen del puntaje, servicio, nombres) se deja tal cual.
 */
export type NotificationLang = 'es' | 'en';
export interface NotificationText {
  title: string;
  message: string;
}

const clip = (s: string | null | undefined, n: number): string => (s ?? '').trim().substring(0, n);

export function highScoreLeadText(
  lang: NotificationLang,
  score: number,
  summary: string | null | undefined,
  service: string | null | undefined
): NotificationText {
  const head = clip(summary, 50);
  const svc = (service ?? '').trim();
  const known = svc && svc.toLowerCase() !== 'unknown';
  if (lang === 'es') {
    return {
      title: `Lead con puntaje alto: ${head || 'nuevo lead de alto valor'}`,
      message: `El contacto obtuvo ${score}/10. Servicio: ${known ? svc : 'sin identificar'}`,
    };
  }
  return {
    title: `High-Score Lead: ${head || 'New high-value lead'}`,
    message: `Contact scored ${score}/10. Service: ${known ? svc : 'unknown'}`,
  };
}

export function subscriptionPausedText(lang: NotificationLang, reason: 'trial_expired' | 'subscription_cancelled'): NotificationText {
  if (lang === 'es') {
    return {
      title: 'Suscripción en pausa',
      message:
        reason === 'trial_expired'
          ? 'Tu periodo de prueba terminó. Reactiva tu suscripción para seguir usando el servicio.'
          : 'Tu suscripción se canceló. Reactívala para seguir usando el servicio.',
    };
  }
  return {
    title: 'Subscription Paused',
    message:
      reason === 'trial_expired'
        ? 'Your trial period has ended. Reactivate your subscription to resume service.'
        : 'Your subscription was cancelled. Reactivate it to resume service.',
  };
}

export function handoffOffHoursText(lang: NotificationLang, teamSummary: string): NotificationText {
  return {
    title: lang === 'es' ? 'Piden hablar con una persona fuera del horario' : 'Human handoff requested outside office hours',
    message: teamSummary,
  };
}

export function handoffText(lang: NotificationLang, contactName: string, teamSummary: string): NotificationText {
  return {
    title: lang === 'es' ? `Conversación pasada a ${contactName}` : `Conversation handed off to ${contactName}`,
    message: teamSummary,
  };
}

export function usage80Text(lang: NotificationLang, used: number, limit: number): NotificationText {
  return lang === 'es'
    ? { title: 'Aviso de uso: 80 % de los mensajes', message: `Usaste ${used} de ${limit} mensajes este mes.` }
    : { title: 'Usage Alert: 80% of messages used', message: `You've used ${used} of ${limit} messages this month.` };
}

export function usage100Text(lang: NotificationLang, limit: number): NotificationText {
  return lang === 'es'
    ? {
        title: 'Llegaste al límite de mensajes',
        message: `Usaste los ${limit} mensajes. Mejora tu plan o compra mensajes adicionales.`,
      }
    : {
        title: 'Message limit reached',
        message: `You've used all ${limit} messages. Upgrade your plan or purchase add-on messages.`,
      };
}

export function whatsappMetaCostText(lang: NotificationLang): NotificationText {
  return lang === 'es'
    ? {
        title: 'Aviso de costo de Meta en WhatsApp',
        message:
          'A partir del mensaje de servicio 1.000 del mes, Meta cobra directamente a tu cuenta de WhatsApp Business — es un costo de Meta hacia tu negocio, no un cargo de GenSmart. No se agrega ningún markup ni comisión de nuestra parte.',
      }
    : {
        title: 'Meta cost notice for WhatsApp',
        message:
          'From the 1,000th service message of the month, Meta charges your WhatsApp Business account directly — it is a Meta cost to your business, not a GenSmart charge. We add no markup or commission.',
      };
}

export type DropiCapReason = 'agent_cap' | 'phone_cap' | 'network_cap' | 'conversation_cap';

export function dropiCapText(lang: NotificationLang, reason: DropiCapReason): NotificationText {
  if (lang === 'es') {
    const what =
      reason === 'agent_cap'
        ? 'el agente alcanzó su máximo de pedidos diarios (max_pedidos_diarios)'
        : reason === 'phone_cap'
          ? 'un mismo teléfono alcanzó el máximo de 2 pedidos en 24 h'
          : reason === 'network_cap'
            ? 'una misma red del chat web alcanzó el máximo de 3 pedidos en 24 h'
            : 'una conversación alcanzó el máximo de 2 pedidos en 24 h';
    return {
      title: 'Pedidos de Dropi en pausa',
      message: `No se creó un pedido contra entrega porque ${what}. Revisa la conversación y contacta al cliente.`,
    };
  }
  const what =
    reason === 'agent_cap'
      ? 'the agent reached its daily order limit (max_pedidos_diarios)'
      : reason === 'phone_cap'
        ? 'the same phone reached the limit of 2 orders in 24 h'
        : reason === 'network_cap'
          ? 'the same web chat network reached the limit of 3 orders in 24 h'
          : 'a conversation reached the limit of 2 orders in 24 h';
  return {
    title: 'Dropi orders paused',
    message: `No cash-on-delivery order was created because ${what}. Check the conversation and contact the customer.`,
  };
}

export function deletionNotExecutedText(lang: NotificationLang): NotificationText {
  return lang === 'es'
    ? {
        title: 'No se borró la cuenta',
        message: 'El borrado programado de tu cuenta no se hizo: primero elimina tus subcuentas.',
      }
    : {
        title: 'Account Deletion Not Executed',
        message: 'Your scheduled account deletion was not executed: remove your sub-accounts first',
      };
}

export function deletionScheduledText(lang: NotificationLang, scheduledAt: Date): NotificationText {
  const date = scheduledAt.toLocaleDateString(lang === 'es' ? 'es-ES' : 'en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  return lang === 'es'
    ? {
        title: 'Borrado de cuenta programado',
        message: `Tu cuenta se borrará el ${date}. Puedes cancelarlo en Ajustes > Datos y privacidad.`,
      }
    : {
        title: 'Account Deletion Scheduled',
        message: `Your account is scheduled for deletion on ${date}. You can cancel this from Settings > Data & Privacy.`,
      };
}
