'use client';

import { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { useReducedMotion } from '../../useReducedMotion';
import { useLanguage, type SupportedLanguage } from '@/contexts/LanguageContext';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import styles from './HeroVideo.module.css';

const HD_QUERY = '(min-width: 760px)';

function VideoPlayer({ lang, resolved }: { lang: SupportedLanguage; resolved: boolean }) {
  const { t } = useSiteTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [soundOn, setSoundOn] = useState(false);
  const [caption, setCaption] = useState('');
  const [captionsOn, setCaptionsOn] = useState(true);
  const reduced = useReducedMotion();

  /*
   * web-66d: subtítulos pintados por la página, no por el navegador. El render nativo de WebVTT cambia la caja
   * del subtítulo con cada frase (~2 s) y Chrome lo cuenta como desplazamiento (CLS 0,045 a 1440). El track
   * sigue en el <video> (accesible y con el botón CC de los controles), pero en modo `hidden`; el texto va en
   * `.captions`, de posición absoluta y alto fijo: cambiar de frase no mueve nada.
   */
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !resolved) return;
    const tracks = video.textTracks;
    const track = tracks[0];
    if (!track) return;
    track.mode = 'hidden';
    const onCue = () => {
      const cues = track.activeCues;
      const text = cues && cues.length ? Array.from(cues, (c) => (c as VTTCue).text).join(' ') : '';
      setCaption(text);
    };
    // El botón CC de los controles nativos pasa el track a `showing` o `disabled`: se respeta su elección
    // y se vuelve a `hidden` para que el navegador no pinte el suyo encima.
    const onChange = () => {
      if (track.mode === 'showing') {
        setCaptionsOn(true);
        track.mode = 'hidden';
      } else if (track.mode === 'disabled') {
        setCaptionsOn(false);
      }
    };
    track.addEventListener('cuechange', onCue);
    tracks.addEventListener('change', onChange);
    return () => {
      track.removeEventListener('cuechange', onCue);
      tracks.removeEventListener('change', onChange);
    };
  }, [lang, resolved]);

  // Se asigna el src en el cliente (sin desajuste de hidratación): 1080p en pantallas anchas, 720p si no.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !resolved) return;
    const hd = window.matchMedia(HD_QUERY).matches;
    video.muted = true;
    video.src = `/video/gensmart-hero-motion-${lang}${hd ? '-1080' : ''}.mp4`;
    video.load();
  }, [lang, resolved]);

  const enableSound = () => {
    const video = videoRef.current;
    if (!video) return;
    if (soundOn) {
      video.muted = true;
      video.controls = false;
      setSoundOn(false);
      return;
    }
    video.muted = false;
    video.controls = true;
    setSoundOn(true);
    video.play().catch(() => {
      /* el navegador puede bloquear la reproducción; el usuario puede usar los controles */
    });
  };

  return (
    <div className={styles.frame}>
      <video
        ref={videoRef}
        className={styles.video}
        autoPlay={!reduced}
        controls={reduced || soundOn}
        muted
        playsInline
        preload="metadata"
        poster={`/site/img/hero-motion-poster-${lang}.webp`}
        aria-label={t('site.home.hero.videoLabel')}
      >
        {resolved ? (
          <track
            kind="captions"
            srcLang={lang}
            label={t('site.home.hero.trackLabel')}
            src={`/video/gensmart-hero-motion-${lang}.vtt`}
            default
          />
        ) : null}
      </video>
      <div className={[styles.captions, soundOn || reduced ? styles.captionsAboveControls : ''].filter(Boolean).join(' ')} aria-hidden="true">
        {captionsOn && caption ? <span className={styles.cue}>{caption}</span> : null}
      </div>
      <button type="button" className={styles.sound} aria-pressed={soundOn} onClick={enableSound}>
        {soundOn ? (
          <Volume2 size="1.35em" aria-hidden="true" />
        ) : (
          <VolumeX size="1.35em" aria-hidden="true" />
        )}
        <span>{soundOn ? t('site.home.hero.soundOff') : t('site.home.hero.soundOn')}</span>
      </button>
    </div>
  );
}

export default function HeroVideo() {
  const { language, isLanguageResolved } = useLanguage();
  return (
    <div className={styles.wrap}>
      <VideoPlayer key={language} lang={language} resolved={isLanguageResolved} />
    </div>
  );
}
