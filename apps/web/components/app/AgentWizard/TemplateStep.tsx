'use client';

import React, { useMemo, useState } from 'react';
import {
  Building2,
  CalendarDays,
  Headphones,
  HeartPulse,
  Sparkles,
  ShoppingBag,
  Store,
  TrendingUp,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import Notice from '../Notice/Notice';
import { categoriesOf, otherLanguageTemplates, storeProviderOf, STORES, visibleTemplates, type TemplateLite } from './wizardFormat';
import { templateLabel } from './templateLabel';
import s from './AgentWizard.module.css';

const ICONS: Record<string, LucideIcon> = {
  'customer-service': Headphones,
  support: Headphones,
  sales: TrendingUp,
  scheduling: CalendarDays,
  'real-estate': Building2,
  healthcare: HeartPulse,
  hospitality: UtensilsCrossed,
  dropshipping: ShoppingBag,
  ecommerce: Store,
};

export const SCRATCH = 'scratch';

export interface TemplateStepProps {
  templates: TemplateLite[];
  /** web-71c: el idioma de la interfaz (antes, el de la organización). */
  language: 'es' | 'en';
  /** id de la plantilla, `scratch` o null. */
  value: string | null;
  onChange: (id: string) => void;
  /** Con el borrador creado ya no se cambia. */
  locked: boolean;
  error: string | null;
}

/** Paso 1: las plantillas reales del idioma de la organización (más las de tiendas), filtros y «Desde cero». */
export default function TemplateStep({ templates, language, value, onChange, locked, error }: TemplateStepProps) {
  const { t } = useTranslation();
  const tw = (k: string, v?: Record<string, string | number>) => t(`agentWizard.template.${k}`, v);
  const shown = useMemo(() => visibleTemplates(templates, language), [templates, language]);
  const other = useMemo(() => otherLanguageTemplates(templates, language), [templates, language]);
  const chosenIsOther = !!value && other.some((x) => x.id === value);
  const [showOther, setShowOther] = useState(chosenIsOther);
  const [filter, setFilter] = useState<string | null>(null);
  const categories = useMemo(() => categoriesOf(showOther ? [...shown, ...other] : shown), [shown, other, showOther]);
  const pass = (x: TemplateLite) => !filter || x.category === filter;
  const catLabel = (c: string) => {
    const key = `agentWizard.template.categories.${c}`;
    const label = t(key);
    return label === key ? c : label;
  };

  const card = (x: TemplateLite, withLang: boolean) => {
    const Icon = (x.category && ICONS[x.category]) || Sparkles;
    const store = storeProviderOf(x);
    return (
      <button
        key={x.id}
        type="button"
        className={s.tpl}
        aria-pressed={value === x.id}
        disabled={locked && value !== x.id}
        onClick={() => onChange(x.id)}
      >
        <span className={s.tplIcon} aria-hidden="true">
          <Icon size={18} />
        </span>
        <span className={s.tplName}>{templateLabel(x, t)}</span>
        {x.description && <span className={s.tplDesc}>{x.description}</span>}
        {(store || withLang) && (
          <span className={s.tplTags}>
            {withLang && <span className={s.tag}>{tw(`lang.${x.language === 'en' ? 'en' : 'es'}`)}</span>}
            {store && <span className={`${s.tag} ${s.tagWarn}`}>{tw('needsStore', { store: STORES[store] ?? store })}</span>}
          </span>
        )}
      </button>
    );
  };

  const main = shown.filter(pass);
  const others = showOther ? other.filter(pass) : [];

  return (
    <>
      {locked && <Notice kind="info">{tw('locked')}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {categories.length > 1 && (
        <div className={s.filters} role="group" aria-label={tw('filter')}>
          <button type="button" className={s.chip} aria-pressed={filter === null} onClick={() => setFilter(null)}>
            {tw('all')}
          </button>
          {categories.map((c) => (
            <button key={c} type="button" className={s.chip} aria-pressed={filter === c} onClick={() => setFilter(c)}>
              {catLabel(c)}
            </button>
          ))}
        </div>
      )}
      <div className={s.tpls}>
        {main.map((x) => card(x, false))}
        {!filter && (
          <button
            type="button"
            className={s.tpl}
            aria-pressed={value === SCRATCH}
            disabled={locked && value !== SCRATCH}
            onClick={() => onChange(SCRATCH)}
          >
            <span className={s.tplIcon} aria-hidden="true">
              <Sparkles size={18} />
            </span>
            <span className={s.tplName}>{tw('scratch')}</span>
            <span className={s.tplDesc}>{tw('scratchDesc')}</span>
          </button>
        )}
      </div>
      {main.length === 0 && filter && <p className={s.count}>{tw('empty')}</p>}
      {other.length > 0 && (
        <button type="button" className={s.textBtn} aria-expanded={showOther} onClick={() => setShowOther((o) => !o)}>
          {showOther ? tw('hideOtherLang') : tw('otherLang')}
        </button>
      )}
      {others.length > 0 && (
        <>
          <h3 className={s.subHeading}>{tw('otherLangHeading')}</h3>
          <div className={s.tpls}>{others.map((x) => card(x, true))}</div>
        </>
      )}
    </>
  );
}
