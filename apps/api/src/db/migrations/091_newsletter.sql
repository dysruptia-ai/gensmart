-- Up Migration
-- web-63: newsletter del blog con doble opt-in, campañas desde Admin y entregas sin duplicados.
-- Solo aditiva: tres tablas nuevas, nada existente cambia.

CREATE TABLE newsletter_subscribers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Siempre en minúsculas (lo normaliza la API); el CHECK lo garantiza
  email TEXT NOT NULL CHECK (email = lower(email)),
  language TEXT NOT NULL CHECK (language IN ('es', 'en')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'unsubscribed')),
  -- blog-index, blog-post:<slug>, blog-category:<cat>
  source TEXT NOT NULL DEFAULT 'blog',
  -- SHA-256 de los tokens (como password_resets): el token en claro solo viaja en el correo
  confirm_token_hash TEXT,
  confirm_expires_at TIMESTAMPTZ,
  confirm_sent_at TIMESTAMPTZ,
  -- El token de baja es un HMAC del id (permanente, se puede volver a calcular al enviar); solo se guarda su hash
  unsubscribe_token_hash TEXT NOT NULL,
  consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- HMAC de la red (IPv4 o /64), nunca la IP en claro
  consent_ip_hash TEXT,
  consent_text_version TEXT NOT NULL,
  confirmed_at TIMESTAMPTZ,
  unsubscribed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX newsletter_subscribers_email_key ON newsletter_subscribers (email);
CREATE UNIQUE INDEX newsletter_subscribers_confirm_token_key ON newsletter_subscribers (confirm_token_hash)
  WHERE confirm_token_hash IS NOT NULL;
CREATE UNIQUE INDEX newsletter_subscribers_unsubscribe_token_key ON newsletter_subscribers (unsubscribe_token_hash);
CREATE INDEX newsletter_subscribers_status_lang_idx ON newsletter_subscribers (status, language);
CREATE INDEX newsletter_subscribers_created_idx ON newsletter_subscribers (created_at DESC);

CREATE TABLE newsletter_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_es TEXT NOT NULL DEFAULT '',
  body_es TEXT NOT NULL DEFAULT '',
  subject_en TEXT NOT NULL DEFAULT '',
  body_en TEXT NOT NULL DEFAULT '',
  post_slug_es TEXT,
  post_slug_en TEXT,
  -- Snapshot del artículo al elegirlo: { title, summary, path } (path = ruta del blog del sitio)
  post_card_es JSONB,
  post_card_en JSONB,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sending', 'sent', 'failed')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ,
  total INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX newsletter_campaigns_created_idx ON newsletter_campaigns (created_at DESC);

CREATE TABLE newsletter_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES newsletter_campaigns(id) ON DELETE CASCADE,
  subscriber_id UUID NOT NULL REFERENCES newsletter_subscribers(id) ON DELETE CASCADE,
  language TEXT NOT NULL CHECK (language IN ('es', 'en')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  -- Marcada justo antes de mandar; si la API se cae a mitad, al volver esa fila no se reenvía
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Un reintento o un reinicio de la API nunca manda dos veces
  CONSTRAINT newsletter_deliveries_campaign_subscriber_key UNIQUE (campaign_id, subscriber_id)
);

CREATE INDEX newsletter_deliveries_campaign_status_idx ON newsletter_deliveries (campaign_id, status);

-- Down Migration
DROP TABLE IF EXISTS newsletter_deliveries;
DROP TABLE IF EXISTS newsletter_campaigns;
DROP TABLE IF EXISTS newsletter_subscribers;
