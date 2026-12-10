import { csvCell } from '../utils/csv';
import { wallClock, type ExportLanguage } from './appointment-export.service';

/**
 * CSV de Contactos (web-76), con el mismo criterio que el de la Agenda (appointment-export.service):
 * encabezados en el idioma de quien exporta, etapa y canal traducidos, fecha AAAA-MM-DD y hora local de la
 * organización con su columna de zona horaria, UTF-8 con BOM y todas las celdas entre comillas.
 */

export interface ContactExportRow {
  name: string | null;
  phone: string | null;
  email: string | null;
  agent_name?: string | null;
  ai_score: number | null;
  funnel_stage: string | null;
  ai_service: string | null;
  source_channel: string | null;
  created_at: Date | string;
}

const LABELS: Record<ExportLanguage, Record<string, string>> = {
  es: {
    name: 'Nombre',
    phone: 'Teléfono',
    email: 'Correo',
    agent: 'Agente',
    score: 'Puntaje',
    stage: 'Etapa',
    service: 'Servicio',
    channel: 'Canal',
    date: 'Fecha',
    time: 'Hora',
    timezone: 'Zona horaria',
  },
  en: {
    name: 'Name',
    phone: 'Phone',
    email: 'Email',
    agent: 'Agent',
    score: 'Score',
    stage: 'Stage',
    service: 'Service',
    channel: 'Channel',
    date: 'Date',
    time: 'Time',
    timezone: 'Time zone',
  },
};

const STAGES: Record<ExportLanguage, Record<string, string>> = {
  es: { lead: 'Lead', opportunity: 'Oportunidad', customer: 'Cliente' },
  en: { lead: 'Lead', opportunity: 'Opportunity', customer: 'Customer' },
};

const CHANNELS: Record<ExportLanguage, Record<string, string>> = {
  es: { web: 'Web', whatsapp: 'WhatsApp', facebook: 'Messenger', instagram: 'Instagram', telegram: 'Telegram', email: 'Correo' },
  en: { web: 'Web', whatsapp: 'WhatsApp', facebook: 'Messenger', instagram: 'Instagram', telegram: 'Telegram', email: 'Email' },
};

export function parseExportLanguage(value: unknown): ExportLanguage {
  return value === 'es' ? 'es' : 'en';
}

/** Servicio sin dato ("unknown" del análisis): celda vacía. */
function serviceCell(service: string | null): string {
  const s = service?.trim() ?? '';
  return !s || s.toLowerCase() === 'unknown' ? '' : s;
}

export function contactsToCsv(rows: ContactExportRow[], lang: ExportLanguage, timeZone: string): string {
  const L = LABELS[lang];
  const tz = timeZone || 'UTC';
  const header = [L.name, L.phone, L.email, L.agent, L.score, L.stage, L.service, L.channel, L.date, L.time, L.timezone];
  const lines = [header.map((h) => csvCell(h, true)).join(',')];
  for (const c of rows) {
    const { date, time } = wallClock(c.created_at, tz);
    const stage = c.funnel_stage ? (STAGES[lang][c.funnel_stage] ?? c.funnel_stage) : '';
    const channel = c.source_channel ? (CHANNELS[lang][c.source_channel] ?? c.source_channel) : '';
    lines.push(
      [c.name ?? '', c.phone ?? '', c.email ?? '', c.agent_name ?? '', c.ai_score ?? '', stage, serviceCell(c.ai_service), channel, date, time, tz]
        .map((v) => csvCell(v, true))
        .join(',')
    );
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}
