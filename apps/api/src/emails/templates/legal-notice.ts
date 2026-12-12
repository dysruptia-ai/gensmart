import { renderEmail, type Block } from '../layout';
import { siteUrl } from '../links';
import { markdownToBlocks } from '../markdown';
import type { EmailLang, RenderedEmail } from '../types';

/**
 * web-82: aviso legal del 12 de diciembre de 2026 (Términos, Privacidad y Cookies) a los dueños de las
 * organizaciones creadas antes del 8 de diciembre. Texto aprobado por Nilson
 * (`Claude outputs/correo-legal-2026-12-12.md`): no se cambia aquí sin su visto bueno.
 * Transaccional: sin enlace de baja. Lo manda `src/scripts/send-legal-notice.ts`.
 */
export const LEGAL_NOTICE_ID = 'terms-2026-12-12';
export const LEGAL_NOTICE_REPLY_TO = 'legal@gensmart.co';

export interface LegalNoticeEmailData {
  /** Nombre del dueño; vacío o null → "Hola:" / "Hi there,". */
  name: string | null | undefined;
}

interface LegalNoticeTexts {
  subject: string;
  preheader: string;
  greeting: (name: string) => string;
  greetingNoName: string;
  /**
   * Markdown simple (lo convierte `markdownToBlocks`, que escapa todo). Sin el nombre: no se mezcla.
   * `{{terms}}`, `{{privacy}}` y `{{cookies}}` son las páginas legales del idioma (en producción,
   * https://www.gensmart.co/…, como en el texto aprobado).
   */
  body: string;
  footer: string;
}

const ES: LegalNoticeTexts = {
  subject: 'Actualizamos los Términos y la Política de privacidad de GenSmart',
  preheader: 'Se aplican a su cuenta desde el 11 de enero de 2027. Le contamos qué cambia.',
  greeting: (name) => `Hola, ${name}:`,
  greetingNoName: 'Hola:',
  body: `Actualizamos los [Términos del servicio]({{terms}}), la [Política de privacidad]({{privacy}}) y la [Política de cookies]({{cookies}}) de GenSmart. Como su cuenta se creó antes del 8 de diciembre de 2026, **las versiones nuevas se aplican a su cuenta desde el 11 de enero de 2027**. Hasta esa fecha sigue rigiendo la versión anterior.

## Lo más importante que cambia

- **Planes y facturación.** Ya no hay plan gratuito: los planes son Solo, Starter, Pro y Enterprise, con una prueba gratis de 15 días. Los cambios de plan se aplican al momento, con prorrateo, y la cancelación se hace efectiva al final del periodo pagado.
- **Arbitraje y renuncia a demandas colectivas.** Las controversias con Dysruptia LLC se resolverán mediante arbitraje individual, conforme a las leyes de Florida (EE. UU.). Lea la sección "Arbitraje obligatorio y renuncia a demandas colectivas" de los Términos.
- **Sus avisos a sus propios clientes.** Usted es responsable de informar a las personas que hablan con sus agentes y de obtener los consentimientos que exija la ley en su país.
- **Aviso de IA en el widget web.** El widget muestra por defecto, antes del primer mensaje, que la persona habla con una inteligencia artificial. Puede desactivarlo en la configuración del widget, pero en ese caso le corresponde a usted dar ese aviso por otro medio.
- **Proveedores y modelos de IA.** GenSmart usa por defecto Claude Haiku 5.5, de Anthropic, en todos los planes. También puede elegir GPT-4o mini (de OpenAI) o los modelos GLM y DeepSeek (a través de OpenRouter); OpenAI además transcribe las notas de voz. Dejamos de ofrecer Claude Sonnet, Claude Haiku 4.5 y GPT-4o, también con clave de API propia en Enterprise, y los agentes que los usaban pasaron a Claude Haiku 5.5. Estos proveedores no usan el contenido de sus conversaciones para entrenar sus modelos.
- **Cookies y medición en nuestro sitio.** Solo si el visitante lo acepta, usamos cookies de analítica (Google Analytics) y de publicidad (Google Ads y el píxel de Meta). Si acepta la publicidad al crear su cuenta, Google Ads puede recibir su correo cifrado (SHA-256), nunca en texto legible. Los pagos de su plan se informan a Google Analytics desde nuestros servidores, sin su correo, su nombre ni los datos de su tarjeta.
- **Idioma.** Si hay diferencias entre la versión en inglés y la versión en español, prevalece la versión en inglés.

## Su derecho a excluirse del arbitraje

Si no quiere que se le apliquen el arbitraje ni la renuncia a demandas colectivas, escriba a [legal@gensmart.co](mailto:legal@gensmart.co) **dentro de los 30 días siguientes a este correo** (a más tardar el 11 de enero de 2027). Incluya su nombre y el correo de su cuenta. Si se excluye, las controversias se resolverán en los tribunales de Florida.

## Si no está de acuerdo

Puede cancelar su suscripción antes del 11 de enero de 2027 desde la sección **Plan y facturación**. Si sigue usando GenSmart después de esa fecha, se entenderá que acepta las versiones nuevas.

Si tiene preguntas, responda a este correo o escríbanos a [legal@gensmart.co](mailto:legal@gensmart.co).

Gracias por confiar en GenSmart.

El equipo de GenSmart
Dysruptia LLC`,
  footer:
    'Recibe este correo porque tiene una cuenta en GenSmart. Es un aviso legal sobre su cuenta y se envía aunque no reciba nuestro boletín.',
};

const EN: LegalNoticeTexts = {
  subject: "We've updated GenSmart's Terms of Service and Privacy Policy",
  preheader: "They apply to your account from January 11, 2027. Here's what changes.",
  greeting: (name) => `Hi ${name},`,
  greetingNoName: 'Hi there,',
  body: `We've updated GenSmart's [Terms of Service]({{terms}}), [Privacy Policy]({{privacy}}) and [Cookie Policy]({{cookies}}). Because your account was created before December 8, 2026, **the new versions apply to your account from January 11, 2027**. Until then, the previous version still applies.

## The main changes

- **Plans and billing.** There is no longer a free plan: the plans are Solo, Starter, Pro and Enterprise, with a 15-day free trial. Plan changes take effect immediately, prorated, and cancellations take effect at the end of the paid period.
- **Arbitration and class action waiver.** Disputes with Dysruptia LLC will be resolved through individual arbitration under the laws of Florida (USA). Please read the "Binding Arbitration and Class Action Waiver" section of the Terms.
- **Your notices to your own customers.** You are responsible for informing the people who talk to your agents and for obtaining any consent required by law in your country.
- **AI notice in the web widget.** By default, the widget shows people, before their first message, that they are talking to an AI. You can turn it off in the widget settings, but then it is up to you to give that notice another way.
- **AI providers and models.** By default, GenSmart uses Anthropic's Claude Haiku 5.5 on every plan. You can also choose GPT-4o mini (from OpenAI) or the GLM and DeepSeek models (through OpenRouter); OpenAI also transcribes voice notes. We no longer offer Claude Sonnet, Claude Haiku 4.5 or GPT-4o, including with your own API key on Enterprise, and agents that used them were moved to Claude Haiku 5.5. These providers don't use the content of your conversations to train their models.
- **Cookies and measurement on our website.** Only if a visitor accepts them, we use analytics cookies (Google Analytics) and advertising cookies (Google Ads and the Meta Pixel). If you accept advertising when you sign up, Google Ads may receive your email address hashed (SHA-256), never in readable form. Your plan payments are reported to Google Analytics from our servers, without your email, your name or your card details.
- **Language.** If the English and Spanish versions differ, the English version prevails.

## Your right to opt out of arbitration

If you don't want the arbitration and class action waiver to apply to you, email [legal@gensmart.co](mailto:legal@gensmart.co) **within 30 days of this email** (no later than January 11, 2027). Include your name and your account email. If you opt out, disputes will be resolved in the courts of Florida.

## If you don't agree

You can cancel your subscription before January 11, 2027 from **Plan & billing** in your dashboard. If you keep using GenSmart after that date, you accept the new versions.

If you have questions, reply to this email or write to [legal@gensmart.co](mailto:legal@gensmart.co).

Thank you for trusting GenSmart.

The GenSmart team
Dysruptia LLC`,
  footer:
    "You're receiving this email because you have a GenSmart account. It's a legal notice about your account and is sent even if you don't receive our newsletter.",
};

const LEGAL_PAGES = ['terms', 'privacy', 'cookies'] as const;

function fillLinks(body: string, lang: EmailLang): string {
  return LEGAL_PAGES.reduce((acc, id) => acc.replace(`{{${id}}}`, siteUrl(id, lang)), body);
}

/**
 * Para el texto plano: los tres enlaces de la primera frase quedan como texto (sin la URL en medio de
 * la frase) y las URL van en una lista aparte, justo después.
 */
function textOnlyBody(body: string, lang: EmailLang): string {
  const labels: string[] = [];
  const first = body.replace(/\[([^\]]+)\]\(\{\{(terms|privacy|cookies)\}\}\)/g, (_m, label: string, id: string) => {
    labels.push(`- ${label}: ${siteUrl(id as (typeof LEGAL_PAGES)[number], lang)}`);
    return label;
  });
  const cut = first.indexOf('\n\n');
  return `${first.slice(0, cut)}\n\n${labels.join('\n')}${first.slice(cut)}`;
}

export function legalNoticeEmail(data: LegalNoticeEmailData, lang: EmailLang): RenderedEmail {
  const t = lang === 'es' ? ES : EN;
  // El nombre va como texto suelto: el layout lo escapa y no pasa por el Markdown.
  const name = (data.name ?? '').replace(/[\r\n]+/g, ' ').trim();
  const greeting: Block = { type: 'paragraph', parts: [name ? t.greeting(name) : t.greetingNoName] };
  const render = (body: string) =>
    renderEmail({ lang, subject: t.subject, preheader: t.preheader, footerReason: t.footer, blocks: [greeting, ...markdownToBlocks(body)] });
  const { subject, html } = render(fillLinks(t.body, lang));
  return { subject, html, text: render(textOnlyBody(t.body, lang)).text };
}
