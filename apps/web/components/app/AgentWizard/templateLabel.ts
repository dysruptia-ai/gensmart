import { genericNameKey, type TemplateLite } from './wizardFormat';

/** Nombre legible de una plantilla en el idioma de la interfaz (las genéricas por categoría; el resto, su nombre). */
export function templateLabel(x: Pick<TemplateLite, 'name' | 'category'>, t: (key: string) => string): string {
  const key = genericNameKey(x);
  return key ? t(`agentWizard.template.names.${key}`) : x.name;
}
