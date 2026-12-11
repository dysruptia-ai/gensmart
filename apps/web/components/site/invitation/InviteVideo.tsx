'use client';

import { useRef, useState } from 'react';
import Image from 'next/image';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import type { SiteLanguage } from '@/lib/site-routes';
import styles from './InviteVideo.module.css';

const T = 'site.invite.video';

/**
 * Video del producto (el mismo del home). Solo se descarga si lo piden: primero el póster con un botón de
 * reproducir; al pulsarlo, el <video> con controles y subtítulos (1080p en pantallas anchas). Caja 16:9 fija.
 */
export default function InviteVideo({ lang }: { lang: SiteLanguage }) {
  const { t } = useSiteTranslation();
  const [src, setSrc] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  function play() {
    const hd = window.matchMedia('(min-width: 760px)').matches;
    setSrc(`/video/gensmart-hero-motion-${lang}${hd ? '-1080' : ''}.mp4`);
    // Tras montar el <video>, se reproduce (el clic del usuario lo permite con sonido)
    requestAnimationFrame(() => {
      videoRef.current?.play().catch(() => undefined);
      videoRef.current?.focus();
    });
  }

  const poster = `/site/img/hero-motion-poster-${lang}.webp`;
  return (
    <div className={styles.vid}>
      {src ? (
        <video ref={videoRef} src={src} poster={poster} controls playsInline aria-label={t(`${T}.label`)}>
          <track kind="captions" srcLang={lang} label={t(`${T}.track`)} src={`/video/gensmart-hero-motion-${lang}.vtt`} default />
        </video>
      ) : (
        <>
          <Image src={poster} alt="" fill sizes="(max-width: 1200px) 100vw, 1200px" />
          <button type="button" className={styles.play} onClick={play} aria-label={t(`${T}.play`)}>
            <span>
              <i aria-hidden="true" />
              {t(`${T}.play`)}
            </span>
          </button>
        </>
      )}
    </div>
  );
}
