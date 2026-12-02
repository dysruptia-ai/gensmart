'use client';

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, MoreHorizontal, type LucideIcon } from 'lucide-react';
import styles from './ActionMenu.module.css';

export interface ActionMenuItem {
  key: string;
  label: string;
  icon?: LucideIcon;
  /** Navega (enlace); si no, `onSelect`. */
  href?: string;
  onSelect?: () => void;
  danger?: boolean;
  dividerBefore?: boolean;
  disabled?: boolean;
  /** Opción elegida de un filtro (menuitemradio). */
  checked?: boolean;
  /** web-56: una línea debajo del nombre (Exportar mes: "Una fila por cita…"). */
  description?: string;
  /** web-56: contenido propio en lugar del nombre (la etapa como píldora en "Mover a"); `label` sigue siendo el nombre accesible. */
  content?: React.ReactNode;
}

export interface ActionMenuProps {
  items: ActionMenuItem[];
  /** Nombre accesible del botón (y del menú). */
  label: string;
  /** Contenido del botón; por defecto, ⋯ (solo ícono: `label` queda como aria-label). */
  trigger?: React.ReactNode;
  triggerClassName?: string;
  /** Alinea el menú al borde derecho del botón (por defecto) o al izquierdo. */
  align?: 'end' | 'start';
  /**
   * `radio`: los ítems son opciones de un filtro (menuitemradio con check).
   * `check` (web-55): varias opciones a la vez (menuitemcheckbox); marcar una no cierra el menú.
   */
  kind?: 'actions' | 'radio' | 'check';
  /** web-56: título pequeño arriba de las opciones ("Mover a", "Exportar noviembre de 2026"). */
  heading?: string;
  /** web-56: nota al pie del menú (texto, no es una opción). */
  note?: string;
  /** Llamado al abrir o cerrar (la tarjeta del Embudo se marca mientras su menú está abierto). */
  onOpenChange?: (open: boolean) => void;
}

/**
 * Menú desplegable de la plataforma nueva (web-49): ⋯ de las tarjetas y tablas, y los filtros en chip.
 * Teclado: Enter/Espacio/↓ abren y enfocan el primero; ↑↓ Inicio Fin se mueven; Esc cierra y devuelve el
 * foco; Tab cierra. Un clic afuera cierra.
 */
export default function ActionMenu({
  items,
  label,
  trigger,
  triggerClassName,
  align = 'end',
  kind = 'actions',
  heading,
  note,
  onOpenChange,
}: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const openChangeRef = useRef(onOpenChange);
  useLayoutEffect(() => {
    openChangeRef.current = onOpenChange;
  });
  useEffect(() => {
    openChangeRef.current?.(open);
  }, [open]);
  // Fijo en la ventana: no lo recorta una fila con desplazamiento ni una tabla
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number } | null>(null);
  const menuId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusFirst = useRef<'first' | 'last' | 'checked'>('first');

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  const menuItems = () =>
    Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[data-menu-item]:not([aria-disabled="true"])') ?? []);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = buttonRef.current?.getBoundingClientRect();
      if (!r) return;
      setPos(align === 'start' ? { top: r.bottom + 6, left: Math.max(8, r.left) } : { top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
    };
    place();
    const onMove = () => setOpen(false);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, align]);

  useEffect(() => {
    if (!open || !pos) return;
    const list = menuItems();
    const checked = list.find((el) => el.getAttribute('aria-checked') === 'true');
    const target =
      focusFirst.current === 'last' ? list[list.length - 1] : focusFirst.current === 'checked' && checked ? checked : list[0];
    target?.focus();
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, pos]);

  function onButtonKey(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      focusFirst.current = e.key === 'ArrowUp' ? 'last' : kind === 'radio' ? 'checked' : 'first';
      setOpen(true);
    }
  }

  function onMenuKey(e: React.KeyboardEvent) {
    const list = menuItems();
    const index = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      list[(index + step + list.length) % list.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      (e.key === 'Home' ? list[0] : list[list.length - 1])?.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  }

  const role = kind === 'radio' ? 'menuitemradio' : kind === 'check' ? 'menuitemcheckbox' : 'menuitem';
  const selectable = kind === 'radio' || kind === 'check';

  return (
    <div ref={wrapRef} className={styles.wrap}>
      <button
        ref={buttonRef}
        type="button"
        className={triggerClassName ?? styles.kebab}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={trigger ? undefined : label}
        title={trigger ? undefined : label}
        onClick={(e) => {
          e.stopPropagation();
          focusFirst.current = kind === 'radio' ? 'checked' : 'first';
          setOpen((v) => !v);
        }}
        onKeyDown={onButtonKey}
      >
        {trigger ?? <MoreHorizontal size={18} aria-hidden="true" />}
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          className={styles.menu}
          style={pos ? { top: pos.top, left: pos.left, right: pos.right } : { visibility: 'hidden' }}
          onKeyDown={onMenuKey}
          onClick={(e) => e.stopPropagation()}
        >
          {heading && (
            <span className={styles.heading} aria-hidden="true">
              {heading}
            </span>
          )}
          {items.map((item) => {
            const Icon = item.icon;
            const content = (
              <>
                {selectable ? (
                  <Check size={15} aria-hidden="true" className={item.checked ? styles.check : styles.checkOff} />
                ) : (
                  Icon && <Icon size={15} aria-hidden="true" className={item.description ? styles.iconTop : undefined} />
                )}
                {item.content ? (
                  <span aria-hidden="true">{item.content}</span>
                ) : item.description ? (
                  <span className={styles.twoLine}>
                    <b className={styles.itemTitle}>{item.label}</b>
                    <span className={styles.itemDescription}>{item.description}</span>
                  </span>
                ) : (
                  <span>{item.label}</span>
                )}
              </>
            );
            const className = `${styles.item} ${item.danger ? styles.danger : ''} ${item.description ? styles.itemTall : ''}`;
            return (
              <React.Fragment key={item.key}>
                {item.dividerBefore && <div className={styles.divider} role="separator" />}
                {item.href && !item.disabled ? (
                  <Link href={item.href} role={role} data-menu-item className={className} tabIndex={-1} onClick={() => setOpen(false)}>
                    {content}
                  </Link>
                ) : (
                  <button
                    type="button"
                    role={role}
                    data-menu-item
                    className={className}
                    tabIndex={-1}
                    aria-checked={selectable ? !!item.checked : undefined}
                    aria-label={item.content ? item.label : undefined}
                    aria-disabled={item.disabled || undefined}
                    onClick={() => {
                      if (item.disabled) return;
                      if (kind !== 'check') close(true);
                      item.onSelect?.();
                    }}
                  >
                    {content}
                  </button>
                )}
              </React.Fragment>
            );
          })}
          {note && (
            <>
              <div className={styles.divider} role="separator" />
              <p className={styles.note}>{note}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
