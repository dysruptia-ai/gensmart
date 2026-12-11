import { BookOpen, CalendarDays, Code2, Globe, Mail, Plug, SquareArrowOutUpRight, type LucideIcon } from 'lucide-react';
import type { ToolType } from './toolFormat';

/** El ícono de cada tipo de herramienta (lista y catálogo). */
export const TOOL_ICONS: Record<ToolType, LucideIcon> = {
  scheduling: CalendarDays,
  rag: BookOpen,
  custom_function: Code2,
  mcp: Plug,
  email_notification: Mail,
  web_scraping: Globe,
  link_button: SquareArrowOutUpRight,
};
