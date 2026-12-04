'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Trash2, Upload } from 'lucide-react';
import {
  PARTNER_COUNTRIES,
  PARTNER_COUNTRY_LATAM,
  PARTNER_LANGUAGES,
  PARTNER_SERVICES,
  partnerDirectoryProfileSchema,
  type PartnerDirectoryLogo,
  type PartnerLanguage,
  type PartnerService,
} from '@gensmart/shared';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import { useTranslation } from '@/hooks/useTranslation';
import Spinner from '@/components/ui/Spinner';
import AppButton from '@/components/app/AppButton/AppButton';
import InboxDialog from '@/components/app/Inbox/InboxDialog';
import styles from './Admin.module.css';
import ps from './AdminPartners.module.css';

export interface AdminDirectoryProfile {
  id: string;
  partnerId: string | null;
  partnerStatus: string | null;
  partnerName: string | null;
  name: string;
  url: string;
  services: PartnerService[];
  countries: string[];
  languages: PartnerLanguage[];
  tagEs: string;
  tagEn: string;
  descriptionEs: string;
  descriptionEn: string;
  published: boolean;
  sortOrder: number;
  logoEs: PartnerDirectoryLogo | null;
  logoEn: PartnerDirectoryLogo | null;
  updatedAt: string;
}

type Form = Omit<AdminDirectoryProfile, 'id' | 'partnerStatus' | 'partnerName' | 'logoEs' | 'logoEn' | 'updatedAt' | 'sortOrder'> & { sortOrder: string };

const EMPTY: Form = {
  partnerId: null,
  name: '',
  url: '',
  services: [],
  countries: [],
  languages: ['es'],
  tagEs: '',
  tagEn: '',
  descriptionEs: '',
  descriptionEn: '',
  published: false,
  sortOrder: '100',
};

const LOGO_TYPES = 'image/png,image/jpeg,image/webp';

/** Las mismas palabras del directorio ("Colombia, Latinoamérica y Estados Unidos"). */
function joinList(items: string[], lang: 'es' | 'en'): string {
  if (items.length <= 1) return items[0] ?? '';
  const last = items[items.length - 1]!;
  const conj = lang === 'es' ? (/^h?i(?![aeiouáéíóú])/i.test(last) ? 'e' : 'y') : 'and';
  return `${items.slice(0, -1).join(', ')} ${conj} ${last}`;
}

/**
 * web-65: ficha pública del directorio (la edita Admin). Logo opcional por idioma (como el de Dysruptia),
 * servicios, países (los del filtro + Latinoamérica), idiomas, etiqueta y descripción en ES y EN y
 * "Publicar en el directorio" (solo sin socio o con el socio aprobado). Vista previa como en el sitio.
 */
export default function AdminDirectoryProfileScreen() {
  const { t, language } = useTranslation();
  const toast = useToast();
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const isNew = params.id === 'new';
  const [profile, setProfile] = useState<AdminDirectoryProfile | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [partners, setPartners] = useState<Array<{ id: string; displayName: string; status: string }>>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>(isNew ? 'ready' : 'loading');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState<PartnerLanguage | null>(null);
  const [previewLang, setPreviewLang] = useState<PartnerLanguage>(language === 'en' ? 'en' : 'es');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const fromProfile = useCallback((p: AdminDirectoryProfile) => {
    setProfile(p);
    setForm({
      partnerId: p.partnerId,
      name: p.name,
      url: p.url,
      services: p.services,
      countries: p.countries,
      languages: p.languages,
      tagEs: p.tagEs,
      tagEn: p.tagEn,
      descriptionEs: p.descriptionEs,
      descriptionEn: p.descriptionEn,
      published: p.published,
      sortOrder: String(p.sortOrder),
    });
  }, []);

  useEffect(() => {
    api
      .get<{ partners: Array<{ id: string; displayName: string; status: string }> }>('/api/admin/partners')
      .then((r) => setPartners(r.partners))
      .catch(() => setPartners([]));
    if (isNew) {
      const pid = search.get('partner');
      if (pid) setForm((f) => ({ ...f, partnerId: pid }));
      return;
    }
    api
      .get<{ profile: AdminDirectoryProfile }>(`/api/admin/partners/directory/${encodeURIComponent(params.id)}`)
      .then((r) => {
        fromProfile(r.profile);
        setState('ready');
      })
      .catch(() => setState('error'));
  }, [isNew, params.id, search, fromProfile]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const toggle = <T extends string>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const partner = partners.find((p) => p.id === form.partnerId) ?? null;
  const canPublish = !form.partnerId || partner?.status === 'approved';
  const countries = useMemo(() => [...PARTNER_COUNTRIES].sort((a, b) => a.name.es.localeCompare(b.name.es, 'es')), []);

  async function save() {
    setError('');
    const body = { ...form, sortOrder: Number(form.sortOrder) };
    const parsed = partnerDirectoryProfileSchema.safeParse(body);
    if (!parsed.success) {
      const field = String(parsed.error.issues[0]?.path[0] ?? '');
      setError(t('admin.partners.directory.invalid', { field: t(`admin.partners.directory.fields.${field}`) }));
      return;
    }
    setSaving(true);
    try {
      const r = isNew
        ? await api.post<{ profile: AdminDirectoryProfile }>('/api/admin/partners/directory', parsed.data)
        : await api.put<{ profile: AdminDirectoryProfile }>(`/api/admin/partners/directory/${profile!.id}`, parsed.data);
      toast.success(t('admin.partners.directory.saved'));
      if (isNew) router.replace(`/admin/partners/directory/${r.profile.id}`);
      else fromProfile(r.profile);
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'PARTNER_NOT_APPROVED'
          ? t('admin.partners.directory.notApproved')
          : err instanceof ApiError && err.code === 'PROFILE_EXISTS'
            ? t('admin.partners.directory.exists')
            : t('admin.common.loadError')
      );
    } finally {
      setSaving(false);
    }
  }

  async function upload(lang: PartnerLanguage, file: File | undefined) {
    if (!file || !profile) return;
    setUploading(lang);
    setError('');
    try {
      const fd = new FormData();
      fd.append('logo', file);
      const r = await api.upload<{ profile: AdminDirectoryProfile }>(`/api/admin/partners/directory/${profile.id}/logo/${lang}`, fd);
      setProfile(r.profile);
      toast.success(t('admin.partners.directory.logoSaved'));
    } catch (err) {
      const code = err instanceof ApiError ? err.code : '';
      setError(
        code === 'FILE_TOO_LARGE'
          ? t('admin.partners.directory.logoTooLarge')
          : code === 'IMAGE_TOO_SMALL'
            ? t('admin.partners.directory.logoTooSmall')
            : code === 'INVALID_IMAGE' || code === 'INVALID_IMAGE_TYPE'
              ? t('admin.partners.directory.logoInvalid')
              : t('admin.common.loadError')
      );
    } finally {
      setUploading(null);
    }
  }

  async function removeLogo(lang: PartnerLanguage) {
    if (!profile) return;
    try {
      const r = await api.delete<{ profile: AdminDirectoryProfile }>(`/api/admin/partners/directory/${profile.id}/logo/${lang}`);
      setProfile(r.profile);
    } catch {
      toast.error(t('admin.common.loadError'));
    }
  }

  async function remove() {
    if (!profile) return;
    try {
      await api.delete(`/api/admin/partners/directory/${profile.id}`);
      toast.success(t('admin.partners.directory.deleted'));
      router.replace('/admin/partners/directory');
    } catch {
      toast.error(t('admin.common.loadError'));
    }
  }

  if (state === 'loading') return <div className={styles.center}><Spinner size="md" /></div>;
  if (state === 'error') {
    return (
      <div className={styles.body}>
        <div className={styles.card} role="alert">
          <p>{t('admin.common.loadError')}</p>
          <Link href="/admin/partners/directory" className={styles.link}>{t('admin.partners.directory.back')}</Link>
        </div>
      </div>
    );
  }

  // Vista previa: lo mismo que pinta DirectorySearch en el sitio
  const pl = previewLang;
  const previewLogo = (pl === 'es' ? profile?.logoEs ?? profile?.logoEn : profile?.logoEn ?? profile?.logoEs) ?? null;
  const where = joinList(
    form.countries.map((c) => (c === PARTNER_COUNTRY_LATAM ? t(`admin.partners.directory.latam.${pl}`) : (PARTNER_COUNTRIES.find((x) => x.code === c)?.name[pl] ?? c))),
    pl
  );
  const langs = joinList(form.languages.map((l, i) => {
    const name = t(`admin.partners.directory.langNames.${pl}.${l}`);
    return pl === 'es' && i > 0 ? name.toLocaleLowerCase('es') : name;
  }), pl);

  return (
    <div className={styles.body}>
      <Link href="/admin/partners/directory" className={styles.backLink}>
        <ArrowLeft size={15} aria-hidden="true" />
        {t('admin.partners.directory.back')}
      </Link>
      <header className={styles.orgHead}>
        <div className={styles.orgTitle}>
          <h1 className={styles.orgName}>{isNew ? t('admin.partners.directory.new') : form.name}</h1>
        </div>
        <div className={styles.orgActions}>
          {!isNew && (
            <button type="button" className={styles.dangerBtn} onClick={() => setConfirmDelete(true)}>
              <Trash2 size={15} aria-hidden="true" /> {t('admin.partners.directory.delete')}
            </button>
          )}
          <AppButton size="sm" fullWidth={false} loading={saving} disabled={saving} onClick={() => void save()}>{t('admin.common.save')}</AppButton>
        </div>
      </header>
      {error && <p className={ps.error} role="alert">{error}</p>}

      <div className={styles.twoCol}>
        <section className={styles.card} aria-labelledby="dir-data">
          <h2 id="dir-data" className={styles.cardTitle}>{t('admin.partners.directory.data')}</h2>
          <div className={ps.formGrid}>
            <label className={ps.label}>
              {t('admin.partners.directory.fields.partnerId')}
              <select className={styles.select} value={form.partnerId ?? ''} onChange={(e) => set('partnerId', e.target.value || null)}>
                <option value="">{t('admin.partners.directory.noUser')}</option>
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>{p.displayName} · {t(`admin.partners.statuses.${p.status}`)}</option>
                ))}
              </select>
            </label>
            <label className={ps.label}>
              {t('admin.partners.directory.fields.name')}
              <input className={styles.input} value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={120} />
            </label>
            <label className={ps.label}>
              {t('admin.partners.directory.fields.url')}
              <input className={styles.input} type="url" value={form.url} onChange={(e) => set('url', e.target.value)} maxLength={300} placeholder="https://" />
            </label>
            <fieldset className={ps.checks}>
              <legend>{t('admin.partners.directory.fields.services')}</legend>
              {PARTNER_SERVICES.map((s) => (
                <label key={s} className={ps.checkItem}>
                  <input type="checkbox" checked={form.services.includes(s)} onChange={() => set('services', toggle(form.services, s))} />
                  {t(`admin.partners.directory.services.${s}`)}
                </label>
              ))}
            </fieldset>
            <fieldset className={ps.checks}>
              <legend>{t('admin.partners.directory.fields.languages')}</legend>
              {PARTNER_LANGUAGES.map((l) => (
                <label key={l} className={ps.checkItem}>
                  <input type="checkbox" checked={form.languages.includes(l)} onChange={() => set('languages', toggle(form.languages, l))} />
                  {t(`admin.partners.directory.langNames.${language === 'en' ? 'en' : 'es'}.${l}`)}
                </label>
              ))}
            </fieldset>
            <fieldset className={ps.checks}>
              <legend>{t('admin.partners.directory.fields.countries')}</legend>
              <label className={ps.checkItem}>
                <input type="checkbox" checked={form.countries.includes(PARTNER_COUNTRY_LATAM)} onChange={() => set('countries', toggle(form.countries, PARTNER_COUNTRY_LATAM))} />
                {t(`admin.partners.directory.latam.${language === 'en' ? 'en' : 'es'}`)}
              </label>
              {countries.map((c) => (
                <label key={c.code} className={ps.checkItem}>
                  <input type="checkbox" checked={form.countries.includes(c.code)} onChange={() => set('countries', toggle(form.countries, c.code))} />
                  {c.name[language === 'en' ? 'en' : 'es']}
                </label>
              ))}
            </fieldset>
            <label className={ps.label}>
              {t('admin.partners.directory.fields.sortOrder')}
              <input className={styles.input} inputMode="numeric" value={form.sortOrder} onChange={(e) => set('sortOrder', e.target.value)} />
              <span className={ps.hint}>{t('admin.partners.directory.sortHint')}</span>
            </label>
            <label className={ps.checkItem}>
              <input type="checkbox" checked={form.published} disabled={!canPublish && !form.published} onChange={(e) => set('published', e.target.checked)} />
              {t('admin.partners.directory.fields.published')}
            </label>
            {!canPublish && <p className={ps.hint}>{t('admin.partners.directory.notApproved')}</p>}
          </div>
        </section>

        <div className={styles.stack}>
          <section className={styles.card} aria-labelledby="dir-texts">
            <h2 id="dir-texts" className={styles.cardTitle}>{t('admin.partners.directory.texts')}</h2>
            <div className={ps.formGrid}>
              {(['Es', 'En'] as const).map((L) => (
                <React.Fragment key={L}>
                  <label className={ps.label}>
                    {t(`admin.partners.directory.fields.tag${L}`)}
                    <input className={styles.input} value={form[`tag${L}`]} onChange={(e) => set(`tag${L}`, e.target.value)} maxLength={120} />
                  </label>
                  <label className={ps.label}>
                    {t(`admin.partners.directory.fields.description${L}`)}
                    <textarea className={ps.textarea} value={form[`description${L}`]} onChange={(e) => set(`description${L}`, e.target.value)} maxLength={600} />
                  </label>
                </React.Fragment>
              ))}
            </div>
          </section>

          <section className={styles.card} aria-labelledby="dir-logos">
            <h2 id="dir-logos" className={styles.cardTitle}>{t('admin.partners.directory.logos')}</h2>
            {isNew ? (
              <p className={ps.hint}>{t('admin.partners.directory.logosAfterSave')}</p>
            ) : (
              <>
                <p className={ps.hint}>{t('admin.partners.directory.logoHint')}</p>
                <div className={ps.logoRow}>
                  {(['es', 'en'] as const).map((l) => {
                    const logo = l === 'es' ? profile?.logoEs : profile?.logoEn;
                    const inputId = `logo-${l}`;
                    return (
                      <div key={l} className={ps.logoBox}>
                        <b>{t(`admin.partners.directory.logoFor.${l}`)}</b>
                        <div className={ps.logoPreview}>
                          {logo ? (
                            // eslint-disable-next-line @next/next/no-img-element -- vista previa del logo (sitio o /uploads)
                            <img src={logo.src} alt="" width={logo.width} height={logo.height} />
                          ) : (
                            <span className={ps.logoEmpty}>{t('admin.partners.directory.noLogo')}</span>
                          )}
                        </div>
                        <div className={ps.actions}>
                          <label htmlFor={inputId} className={styles.ghostBtn} aria-busy={uploading === l || undefined}>
                            <Upload size={14} aria-hidden="true" /> {t('admin.partners.directory.upload')}
                          </label>
                          <input
                            id={inputId}
                            type="file"
                            accept={LOGO_TYPES}
                            className="gsSr"
                            disabled={uploading !== null}
                            onChange={(e) => {
                              void upload(l, e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                          {logo && (
                            <button type="button" className={styles.ghostBtn} onClick={() => void removeLogo(l)}>{t('admin.partners.directory.removeLogo')}</button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </div>
      </div>

      <section className={styles.card} aria-labelledby="dir-preview">
        <div className={styles.cardHead}>
          <h2 id="dir-preview" className={styles.cardTitle}>{t('admin.partners.directory.preview')}</h2>
          <div className={ps.langSwitch} role="group" aria-label={t('admin.partners.directory.previewLang')}>
            {(['es', 'en'] as const).map((l) => (
              <button key={l} type="button" className={styles.ghostBtn} aria-pressed={previewLang === l} onClick={() => setPreviewLang(l)}>
                {l.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <div className={ps.preview} lang={pl}>
          <span className={ps.previewLogo}>
            {previewLogo ? (
              // eslint-disable-next-line @next/next/no-img-element -- vista previa
              <img src={previewLogo.src} alt={form.name} width={previewLogo.width} height={previewLogo.height} />
            ) : (
              <span className={ps.logoEmpty}>{form.name}</span>
            )}
          </span>
          <div>
            <h3 className={ps.previewName}>{form.name || '—'}</h3>
            <p className={ps.previewMeta}>{pl === 'es' ? form.tagEs : form.tagEn}</p>
            <p className={ps.previewDesc}>{pl === 'es' ? form.descriptionEs : form.descriptionEn}</p>
            <dl className={ps.previewFacts}>
              <div><dt>{t(`admin.partners.directory.previewLabels.${pl}.services`)}</dt><dd>{form.services.map((s) => t(`admin.partners.directory.serviceNames.${pl}.${s}`)).join(' · ') || '—'}</dd></div>
              <div><dt>{t(`admin.partners.directory.previewLabels.${pl}.where`)}</dt><dd>{where || '—'}</dd></div>
              <div><dt>{t(`admin.partners.directory.previewLabels.${pl}.languages`)}</dt><dd>{langs || '—'}</dd></div>
            </dl>
          </div>
        </div>
      </section>

      {confirmDelete && (
        <InboxDialog
          title={t('admin.partners.directory.deleteTitle', { name: form.name })}
          role="alertdialog"
          onClose={() => setConfirmDelete(false)}
          footer={
            <div className={styles.footer}>
              <AppButton size="sm" variant="secondary" fullWidth={false} onClick={() => setConfirmDelete(false)}>{t('admin.common.cancel')}</AppButton>
              <button type="button" className={`${styles.dangerBtn} ${styles.dangerSolid}`} onClick={() => void remove()}>{t('admin.partners.directory.delete')}</button>
            </div>
          }
        >
          <p className={styles.dialogText}>{t('admin.partners.directory.deleteText')}</p>
        </InboxDialog>
      )}
    </div>
  );
}
