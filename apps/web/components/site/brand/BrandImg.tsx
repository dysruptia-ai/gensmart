import type { ImgHTMLAttributes } from 'react';

interface BrandImgProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'alt' | 'width' | 'height'> {
  src: string;
  alt: string;
  width: number;
  height: number;
}

/**
 * Imagen del kit de marca tal cual (SVG y PNG de `public/brand`). Sin `next/image`: los SVG no se
 * optimizan y las insignias deben mostrarse con el mismo archivo que se descarga. `width`/`height`
 * siempre, para reservar el espacio (CLS 0).
 */
export default function BrandImg({ src, alt, width, height, loading = 'lazy', ...rest }: BrandImgProps) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- archivo del kit servido tal cual (ver arriba)
    <img src={src} alt={alt} width={width} height={height} loading={loading} decoding="async" {...rest} />
  );
}
