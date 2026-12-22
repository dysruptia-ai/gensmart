/**
 * web-101: qué herramientas del agente puede usar el seguimiento proactivo. Solo consultas; todo lo demás
 * queda fuera por defecto (también cualquier herramienta interna que se agregue en el futuro). Sin efectos.
 */
import type { AgentToolset } from './agent-tools.service';
import type { MCPToolAnnotations } from './mcp-client.service';

/** Dropi ventas: buscar, ver opciones, cotizar y consultar un pedido. Nunca preparar ni confirmar. */
export const DROPI_READ_ONLY_TOOLS = [
  'dropi_buscar_productos',
  'dropi_listar_categorias',
  'dropi_ver_opciones',
  'dropi_cotizar_envio',
  'dropi_estado_pedido',
] as const;

const READ_VERBS = new Set(
  'get list search find read check lookup fetch retrieve query buscar listar consultar ver obtener estado'.split(' ')
);

/** Con cualquiera de estas palabras en el nombre, la herramienta queda fuera. */
const WRITE_WORDS = new Set(
  (
    'create add update edit delete remove cancel send post put book confirm pay ' +
    'crear agregar actualizar eliminar borrar cancelar enviar confirmar preparar pagar reservar agendar ' +
    // Más verbos que escriben, para nombres mixtos ("find_or_create", "get_and_reset")
    'set save insert upsert replace reset clear archive submit execute run trigger generate sync import charge refund ' +
    'approve reject assign subscribe unsubscribe register place buy purchase checkout notify mark upload publish draft ' +
    'modificar guardar comprar registrar generar anular reembolsar notificar marcar subir publicar quitar'
  ).split(' ')
);

/** "getOrderStatus", "get-order-status" y "Ver Estado" → palabras en minúsculas y sin tildes. */
function nameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Cotizar un envío, por nombre exacto (sin distinguir mayúsculas). "quote" no es un verbo de lectura: `quote_order` queda fuera. */
const SHIPPING_QUOTE_TOOLS = new Set(['quote_shipping', 'calculate_shipping', 'shipping_rates', 'get_shipping_rates', 'cotizar_envio']);

/**
 * ¿Es de pedidos? En un MCP genérico no hay forma de comprobar que el pedido es del cliente de la conversación,
 * así que quedan fuera siempre, declare lo que declare el servidor. Busca dentro de la palabra ("getorderstatus").
 */
function isOrderTool(words: string[]): boolean {
  return words.some((w) => w.includes('order') || w.includes('pedido') || w === 'orden' || w === 'ordenes');
}

/**
 * ¿Una herramienta MCP es de solo consulta? Las de pedidos, nunca. Si el servidor declara algo (`annotations`),
 * manda eso; si no, el nombre: empieza por un verbo de lectura y no contiene ninguno de escritura, o es una
 * de las cotizaciones de envío conocidas. En la duda, no.
 */
export function isReadOnlyMcpTool(originalName: string, annotations?: MCPToolAnnotations): boolean {
  const words = nameWords(originalName);
  const first = words[0] ?? '';
  if (isOrderTool(words)) return false;
  if (annotations?.readOnlyHint === false || annotations?.destructiveHint === true) return false;
  if (SHIPPING_QUOTE_TOOLS.has(originalName.trim().toLowerCase())) return true;
  if (annotations && (annotations.readOnlyHint !== undefined || annotations.destructiveHint !== undefined)) {
    // Una declaración que contradice el nombre ("create_customer" de solo lectura) es una duda: fuera.
    return annotations.readOnlyHint === true && !WRITE_WORDS.has(first);
  }
  if (!READ_VERBS.has(first) || words.some((w) => WRITE_WORDS.has(w))) return false;
  // "check_in" y "check_out" son acciones
  return !(first === 'check' && (words[1] === 'in' || words[1] === 'out'));
}

/** ¿Esta herramienta del conjunto es de solo consulta? */
function isAllowed(name: string, toolset: AgentToolset): boolean {
  if (name === 'check_availability') return toolset.agentTools.some((t) => t.type === 'scheduling');
  if ((DROPI_READ_ONLY_TOOLS as readonly string[]).includes(name)) return toolset.dropiSales !== null;
  const mcp = toolset.mcpToolMap[name];
  return !!mcp && isReadOnlyMcpTool(mcp.originalToolName, mcp.annotations);
}

/** El conjunto recortado a las consultas. El ejecutor rechaza cualquier otra (`readOnly`). */
export function readOnlyFollowupTools(toolset: AgentToolset): AgentToolset {
  // Una función propia con el nombre de una permitida ("check_availability") no se cuela: el nombre quedaría repetido
  const count = (name: string): number => toolset.tools.filter((t) => t.name === name).length;
  const tools = toolset.tools.filter((t) => count(t.name) === 1 && isAllowed(t.name, toolset));
  const names = new Set(tools.map((t) => t.name));
  return {
    ...toolset,
    tools,
    mcpToolMap: Object.fromEntries(Object.entries(toolset.mcpToolMap).filter(([name]) => names.has(name))),
    readOnly: true,
  };
}
