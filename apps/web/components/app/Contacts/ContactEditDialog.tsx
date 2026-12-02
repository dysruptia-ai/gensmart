'use client';

import React, { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import InboxDialog from '../Inbox/InboxDialog';
import InboxButton from '../Inbox/InboxButton';
import TextField from '../TextField/TextField';
import styles from './ContactEditDialog.module.css';

export interface ContactEditValues {
  name: string;
  email: string;
  phone: string;
}

export interface ContactEditDialogProps {
  initial: ContactEditValues;
  onClose: () => void;
  /** Recibe solo lo que cambió; devuelve true si se guardó. */
  onSave: (changes: Partial<ContactEditValues>) => Promise<boolean>;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Editar nombre, correo y teléfono (`PUT /api/contacts/:id`, como producción). Se manda solo lo que cambió;
 * la API exige nombre no vacío y correo válido, así que se avisa antes de enviar.
 */
export default function ContactEditDialog({ initial, onClose, onSave }: ContactEditDialogProps) {
  const { t } = useTranslation();
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<keyof ContactEditValues, string>>>({});
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const changes: Partial<ContactEditValues> = {};
    (['name', 'email', 'phone'] as const).forEach((k) => {
      if (form[k].trim() !== initial[k]) changes[k] = form[k].trim();
    });
    const next: typeof errors = {};
    if (changes.name !== undefined && !changes.name) next.name = t('contactDetail.edit.nameRequired');
    if (changes.email !== undefined && !EMAIL.test(changes.email)) next.email = t('contactDetail.edit.emailInvalid');
    if (changes.phone !== undefined && changes.phone.length > 50) next.phone = t('contactDetail.edit.phoneLong');
    setErrors(next);
    if (Object.keys(next).length) return;
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    const ok = await onSave(changes);
    setSaving(false);
    if (ok) onClose();
  }

  return (
    <InboxDialog
      title={t('contactDetail.edit.title')}
      onClose={() => !saving && onClose()}
      footer={
        <>
          <InboxButton onClick={onClose} disabled={saving}>
            {t('contactDetail.edit.cancel')}
          </InboxButton>
          <InboxButton variant="primary" type="submit" form="contact-edit-form" loading={saving}>
            {t('contactDetail.edit.save')}
          </InboxButton>
        </>
      }
    >
      <form id="contact-edit-form" className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
        <TextField
          label={t('contactDetail.edit.name')}
          value={form.name}
          error={errors.name}
          autoComplete="off"
          data-autofocus
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
        />
        <TextField
          label={t('contactDetail.edit.email')}
          type="email"
          value={form.email}
          error={errors.email}
          autoComplete="off"
          onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
        />
        <TextField
          label={t('contactDetail.edit.phone')}
          type="tel"
          value={form.phone}
          error={errors.phone}
          autoComplete="off"
          onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
        />
      </form>
    </InboxDialog>
  );
}
