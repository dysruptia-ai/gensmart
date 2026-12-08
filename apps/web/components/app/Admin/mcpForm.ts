/**
 * El formulario del panel de Proveedores MCP (web-61): filas en vez de JSON a mano.
 * Sin React para poder probarlo (`adminFormat.test.ts`).
 */
import { z } from 'zod';
import { parseEvents } from './adminFormat';

export type MatchStrategy = 'domain_contains' | 'domain_exact' | 'url_prefix' | 'regex';
export type Transport = 'sse' | 'streamable-http';
export const MATCH_STRATEGIES: MatchStrategy[] = ['domain_contains', 'domain_exact', 'url_prefix', 'regex'];

export interface AutoHeader {
  key: string;
  value_ref: string;
  description?: string;
}

export interface UserHeader {
  key: string;
  label_en: string;
  label_es: string;
  help_url?: string;
  help_text_en?: string;
  help_text_es?: string;
  required: boolean;
  min_length?: number;
}

export interface ProviderProfile {
  id: string;
  name: string;
  description?: string;
  logo_url?: string;
  match_url_pattern: string;
  match_strategy: MatchStrategy;
  default_transport: Transport;
  default_server_url?: string;
  auto_injected_headers: AutoHeader[];
  user_configurable_headers: UserHeader[];
  supported_events: string[];
  is_active: boolean;
}

export type ValueSource = 'platform_setting' | 'fixed';

export interface AutoHeaderRow {
  key: string;
  source: ValueSource;
  value: string;
  description: string;
}

export interface UserHeaderRow {
  key: string;
  label_es: string;
  label_en: string;
  help_text_es: string;
  help_text_en: string;
  help_url: string;
  required: boolean;
  min_length: string;
}

export interface ProviderForm {
  id: string;
  name: string;
  description: string;
  logo_url: string;
  match_url_pattern: string;
  match_strategy: MatchStrategy;
  default_transport: Transport;
  default_server_url: string;
  autoHeaders: AutoHeaderRow[];
  userHeaders: UserHeaderRow[];
  events: string;
  is_active: boolean;
}

export const EMPTY_AUTO_ROW: AutoHeaderRow = { key: '', source: 'platform_setting', value: '', description: '' };
export const EMPTY_USER_ROW: UserHeaderRow = {
  key: '',
  label_es: '',
  label_en: '',
  help_text_es: '',
  help_text_en: '',
  help_url: '',
  required: true,
  min_length: '',
};

export const EMPTY_FORM: ProviderForm = {
  id: '',
  name: '',
  description: '',
  logo_url: '',
  match_url_pattern: '',
  match_strategy: 'domain_contains',
  default_transport: 'streamable-http',
  default_server_url: '',
  autoHeaders: [],
  userHeaders: [],
  events: '',
  is_active: true,
};

/** `platform_setting:mastershop_api_key` → { source, value }. */
export function splitValueRef(ref: string): { source: ValueSource; value: string } {
  if (ref.startsWith('fixed:')) return { source: 'fixed', value: ref.slice('fixed:'.length) };
  if (ref.startsWith('platform_setting:')) return { source: 'platform_setting', value: ref.slice('platform_setting:'.length) };
  return { source: 'platform_setting', value: ref };
}

export function toForm(p: ProviderProfile): ProviderForm {
  return {
    id: p.id,
    name: p.name,
    description: p.description ?? '',
    logo_url: p.logo_url ?? '',
    match_url_pattern: p.match_url_pattern,
    match_strategy: p.match_strategy,
    default_transport: p.default_transport,
    default_server_url: p.default_server_url ?? '',
    autoHeaders: (p.auto_injected_headers ?? []).map((h) => ({ key: h.key, ...splitValueRef(h.value_ref), description: h.description ?? '' })),
    userHeaders: (p.user_configurable_headers ?? []).map((h) => ({
      key: h.key,
      label_es: h.label_es,
      label_en: h.label_en,
      help_text_es: h.help_text_es ?? '',
      help_text_en: h.help_text_en ?? '',
      help_url: h.help_url ?? '',
      required: h.required,
      min_length: h.min_length !== undefined ? String(h.min_length) : '',
    })),
    events: (p.supported_events ?? []).join(', '),
    is_active: p.is_active,
  };
}

const opt = (v: string): string | undefined => (v.trim() ? v.trim() : undefined);

/** El cuerpo que espera la API (mismas reglas que `providerCreateSchema` en routes/admin.ts). */
export const providerSchema = z.object({
  id: z.string().min(1).max(50).regex(/^[a-z0-9_-]+$/, 'a-z, 0-9, - _'),
  name: z.string().min(1).max(100),
  description: z.string().max(2000).optional(),
  logo_url: z.string().url().optional(),
  match_url_pattern: z.string().min(1).max(500),
  match_strategy: z.enum(['domain_contains', 'domain_exact', 'url_prefix', 'regex']),
  default_transport: z.enum(['sse', 'streamable-http']),
  default_server_url: z.string().url().optional(),
  auto_injected_headers: z
    .array(
      z.object({
        key: z.string().min(1).max(100),
        value_ref: z.string().regex(/^(platform_setting|fixed):.+/),
        description: z.string().max(500).optional(),
      })
    )
    .max(20),
  user_configurable_headers: z
    .array(
      z.object({
        key: z.string().min(1).max(100),
        label_en: z.string().min(1).max(100),
        label_es: z.string().min(1).max(100),
        help_url: z.string().url().optional(),
        help_text_en: z.string().max(500).optional(),
        help_text_es: z.string().max(500).optional(),
        required: z.boolean(),
        min_length: z.number().int().min(1).max(1000).optional(),
      })
    )
    .max(20),
  supported_events: z.array(z.string().min(1).max(100)).max(50),
  is_active: z.boolean(),
});
export type ProviderPayload = z.infer<typeof providerSchema>;

export function fromForm(f: ProviderForm): unknown {
  return {
    id: f.id.trim(),
    name: f.name.trim(),
    description: opt(f.description),
    logo_url: opt(f.logo_url),
    match_url_pattern: f.match_url_pattern.trim(),
    match_strategy: f.match_strategy,
    default_transport: f.default_transport,
    default_server_url: opt(f.default_server_url),
    auto_injected_headers: f.autoHeaders.map((h) => ({
      key: h.key.trim(),
      value_ref: `${h.source}:${h.value.trim()}`,
      description: opt(h.description),
    })),
    user_configurable_headers: f.userHeaders.map((h) => ({
      key: h.key.trim(),
      label_en: h.label_en.trim(),
      label_es: h.label_es.trim(),
      help_url: opt(h.help_url),
      help_text_en: opt(h.help_text_en),
      help_text_es: opt(h.help_text_es),
      required: h.required,
      min_length: h.min_length.trim() ? Number(h.min_length) : undefined,
    })),
    supported_events: parseEvents(f.events),
    is_active: f.is_active,
  };
}
