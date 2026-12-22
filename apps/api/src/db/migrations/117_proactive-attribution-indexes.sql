-- Up Migration
-- web-102: atribución del seguimiento proactivo. Solo índices: las citas y los pedidos de una conversación
-- se buscaban recorriendo la tabla (la consulta tardaba unos 4 s con 12.000 citas y 12.000 pedidos).
CREATE INDEX IF NOT EXISTS idx_appointments_conversation
  ON appointments (conversation_id, created_at) WHERE conversation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_dropi_orders_conversation
  ON dropi_orders (conversation_id, created_at) WHERE conversation_id IS NOT NULL;

-- Down Migration
DROP INDEX IF EXISTS idx_dropi_orders_conversation;
DROP INDEX IF EXISTS idx_appointments_conversation;
