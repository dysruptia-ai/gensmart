-- Up Migration
-- web-110. Aditiva.
--
-- store_orders: pedidos pagados en una tienda en línea conectada, de clientes que ya son contactos. Hoy solo
-- llega Tiendanube (POST /api/internal/tiendanube/mark-customer); sirve igual para otras tiendas.
-- Sin datos de tarjeta, dirección, teléfono ni correo: el cliente queda relacionado por store_order_contacts.
CREATE TABLE IF NOT EXISTS store_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  -- Id de la tienda y del pedido en la plataforma
  store_id TEXT NOT NULL,
  external_order_id TEXT NOT NULL,
  -- La conversación a la que se le cuenta el pedido en los resultados del seguimiento
  conversation_id UUID NULL REFERENCES conversations(id) ON DELETE SET NULL,
  total NUMERIC(14, 2) NULL,
  currency VARCHAR(3) NULL,
  status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'cancelled', 'refunded')),
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (platform, store_id, external_order_id)
);
CREATE INDEX IF NOT EXISTS idx_store_orders_org_paid ON store_orders (organization_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS idx_store_orders_conversation ON store_orders (conversation_id, paid_at) WHERE conversation_id IS NOT NULL;

-- Una persona puede tener un contacto por canal: el pedido es de todos.
CREATE TABLE IF NOT EXISTS store_order_contacts (
  store_order_id UUID NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  PRIMARY KEY (store_order_id, contact_id)
);
CREATE INDEX IF NOT EXISTS idx_store_order_contacts_contact ON store_order_contacts (contact_id);

ALTER TABLE store_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_store_orders ON store_orders
  USING (organization_id::text = COALESCE(current_setting('app.current_org_id', true), organization_id::text));
ALTER TABLE store_order_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE store_order_contacts FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation_store_order_contacts ON store_order_contacts
  USING (organization_id::text = COALESCE(current_setting('app.current_org_id', true), organization_id::text));

-- Con reason = 'goal_reached', qué cumplió el cliente: 'appointment', 'order' o 'self_reported_purchase'.
ALTER TABLE agent_followups ADD COLUMN IF NOT EXISTS goal_kind TEXT NULL;

-- Down Migration
ALTER TABLE agent_followups DROP COLUMN IF EXISTS goal_kind;
DROP TABLE IF EXISTS store_order_contacts;
DROP TABLE IF EXISTS store_orders;
